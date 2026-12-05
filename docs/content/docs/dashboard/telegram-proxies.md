---
title: "Telegram proxies"
description: "Issue personal MTProxy links and manage a RADIUS-backed SOCKS5 listener"
---

## Manage protocol access

Open **Users & VPN → RADIUS & UM → Protocol access**, select the router, and choose the **SOCKS5** or **Telegram MTProxy** column of the access matrix. Both protocol dashboards include a **RADIUS protocol access** link that selects the current router and protocol. Global account credentials and profiles are managed in the **User Manager** workspace.

### Issue a personal MTProxy link

1. Choose **Telegram MTProxy** in **Protocol access**.
2. Choose **Issue link**, search for an eligible User Manager account, and pick an expiry. The calendar has month and year selectors and uses local time. The device-scoped mapping supports account names up to 35 UTF-8 bytes.
3. Scan the QR code with a phone camera or open the link in Telegram and confirm the proxy. The code is generated locally from the standard Telegram HTTPS proxy link. For manual setup, choose **Settings → Data and Storage → Proxy Settings → Add Proxy → MTProto** in Telegram and enter the server, port and full secret from the receipt. Copy the details before closing the receipt. The link contains a bearer secret and anyone holding it can use it.
4. Choose **Change expiry** to renew access, **Rotate secret** to replace a lost or shared link, or **Revoke** to withdraw access. Rotation produces a fresh link. The inventory shows usernames and expiry times and omits the secrets.

The official Telegram MTProxy client sends a secret at connection time. User Manager supplies the account identity for administrative issuance and renewal. The service keeps track of which personal key belongs to each account. [Telegram proxy documentation](https://core.telegram.org/proxy)

While the dashboard is running, it checks managed keys every minute. A confirmed disabled or deleted account triggers revocation. A failed account lookup leaves the key subject to its existing expiry. Read the last reconciliation time in the dashboard. User Manager profile quotas and RADIUS session accounting are separate from this check. Expiry bounds new proxy connections, and an existing Telegram connection can outlive a key change.

## Manage SOCKS5

Open **Users & VPN → SOCKS5** to inspect the configured container, public endpoint, RADIUS endpoint, lifecycle and resource usage. The service controls start or stop that container and change its startup, logging and memory settings. Stop the container before changing its memory limit. The routing view shows active routing marks for the container and opens the routing and destination-list editors.

### Change one user's SOCKS5 access

Open **RADIUS & UM → Protocol access**, select the router and use the switch in the user’s **SOCKS5** cell. The change saves immediately for that account. Use the reset control in the same cell to inherit the protocol default again. For routers still using native SOCKS5 access, use the native controls for that protocol. Blocking a user rejects new direct and TLS-wrapped SOCKS5 connections and closes that user's open proxy connections. Other users keep their sessions. The account's password, profiles, OpenVPN access and personal MTProxy keys keep their existing settings.

Accounts start with SOCKS5 allowed. Allowing an account that is globally disabled in User Manager still leaves RADIUS authentication disabled for that account. The SOCKS5 setting belongs to the exact username and survives container and dashboard restarts. If an operator deletes and later recreates a blocked username, the replacement account inherits its SOCKS5 restriction until an operator allows it.

For Telegram, add a **SOCKS5** proxy and enter the public host, TCP port, User Manager username and password. A direct SOCKS5 connection transmits those login credentials without transport encryption between Telegram and the proxy. Avoid placing the password in a shareable URL.

## Connected users and disconnects

The **Overview** on SOCKS5 and Telegram MTProxy shows the accounts observed with open sockets and the accounts permitted to connect. An eligible SOCKS5 user needs an enabled User Manager account and an allowed SOCKS5 policy. An eligible MTProxy user needs an enabled User Manager account and an enabled, unexpired personal credential. Each row shows the number of open connections at the displayed sample time. An unavailable sample is shown as unknown.

Select a connected account and choose **Disconnect** to close its current sockets on that protocol. The account can reconnect using its existing credentials. Use the RADIUS management link to withdraw future access. Disconnect is available when the dashboard has write permission and the deployed runtime supports targeted closure. Older managed images continue to provide their existing controls and usage data.

## Inspect an individual connection

Open **Audit** on the SOCKS5 or Telegram MTProxy page and choose the router. Each row represents one successful SOCKS5 TCP connection or one authenticated Telegram transport connection. The **User** column identifies the SOCKS5 login or the account that owns the Telegram credential. A shared Telegram link therefore identifies its owner even when someone else uses it.

The table shows the source IPv4 or IPv6 address observed by the relay. The dashboard looks up its approximate city and country in the local GeoIP database and displays the country flag when available. Start times use your browser’s local time. **Upload** counts bytes from the client and **Download** counts bytes returned to it during that connection.

Select a row to inspect exact byte counts, the last observation time and, for a closed connection, its end time.

For **Connected** rows, the duration and byte counts run through the last observation. **Closed** rows have a confirmed end time and final counters. **Interrupted** means the relay recovered a previously open connection after a restart. **Unknown** means the dashboard lost sight of the connection or its sample is stale. In these last two states, **At least** gives the duration observed so far.

Session history starts when an audit-capable relay and the dashboard collect individual connections. Older images can continue supplying aggregate usage. If collection stops long enough for the relay’s recent-connection buffer to fill, some connections during that gap may be missing. The dashboard stores the session history in `proxy-usage.db` beside its events database and retains up to `dashboard.maxEvents` historical rows per router and protocol, in addition to active rows.

## Read usage history

Both protocol dashboards open on **Overview**. Select a period of 24 hours, 7 days, 30 days, 90 days or **All time** and choose an account to see its upload, download, successful connections and observed peak simultaneous connections. The account table includes the most recent observed activity. The account filter retains users with historical observations after they lose permission or their credentials expire. Select **All users** to return to the combined timeline. Short windows use hourly buckets and longer windows use UTC days. All-time charts group long histories into multi-day intervals while keeping lifetime totals.

The dashboard samples in the background every 30 seconds. SOCKS5 counts forwarded payload bytes and successful TCP CONNECT requests. Telemt supplies both byte directions and authenticated connection counters for the personal credentials assigned to this router. A Telegram client can open multiple transport connections during one visit. The peak is the highest simultaneous count seen at a sample.

The first sample sets the baseline. Subsequent deltas are recorded in the hour in which the dashboard observes them. A collection gap leaves the missing buckets empty. When cumulative counters survive a gap, their difference appears at the next successful sample. Historical hourly totals remain in `proxy-usage.db` beside the dashboard events database across process restarts and credential revocation.

## Connect a managed router

For image tags, required mounts and release commands, see [SOCKS5 and Telegram MTProxy images](/docs/guides/telegram-proxy-images).

Add these optional fields to that router's entry in the devices configuration. The SOCKS5 entry identifies an existing container by its exact name. The MTProxy entry identifies a private Telemt administration endpoint. Store the bearer token in an owner-readable file on the dashboard host and set Telemt's administration authorization header to the matching bearer value.

```json
{
  "socks5": {
    "containerName": "socks-radius",
    "publicHost": "proxy.example.net",
    "publicPort": 1080,
    "accessDirectory": "/usb1/home-socks5-access"
  },
  "mtproxy": {
    "apiUrl": "https://172.22.109.2:9444",
    "tokenFrom": "file:/etc/mikrotik-mcp/telemt.token",
    "caFile": "/etc/mikrotik-mcp/telemt-ca.pem",
    "maxCredentialHours": 720,
    "usageMetrics": true
  }
}
```

Configure Telemt's public link host and port for the Telegram listener. Keep its administration endpoint accessible only to the dashboard host. The optional CA file allows the dashboard to verify a privately issued certificate. The dashboard applies device access scopes and read-only mode to management actions.

Set `socks5.accessDirectory` for a container that runs the SOCKS5 access gate. Mount this dedicated router directory read-only inside the container at `/run/socks-access`. The gate requires its `policy-v1` file and reads one restriction per username. The dashboard uses the router's SFTP connection to update these restrictions. Existing deployments can omit this setting until the gate is installed.

To collect SOCKS5 usage, mount a separate writable directory named after the access directory with the suffix `-usage` at `/run/socks-usage` and install the accounting-capable gate. For MTProxy, enable per-user Telemt telemetry and expose the authenticated `GET /metrics` endpoint on the same private origin as the administration API before setting `usageMetrics`. The configuration in `deployments/portal/relays/telegram/` uses the existing private TLS listener. The Telegram client port only handles proxy traffic. [Telegram proxy link format](https://core.telegram.org/api/links#proxy-links)
