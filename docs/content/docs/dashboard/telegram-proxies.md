---
title: "Telegram proxies"
description: "Issue personal MTProxy links and manage a RADIUS-backed SOCKS5 listener"
---

## Issue a personal MTProxy link

1. Select the router in **Users & VPN → Telegram MTProxy**.
2. Choose **Issue link**, enter the exact username of an enabled RouterOS User Manager account, and select an expiry. The device-scoped mapping supports account names up to 35 UTF-8 bytes.
3. Copy the generated link and deliver it privately to that user. Opening it in Telegram adds the proxy. The link contains a bearer secret and anyone holding it can use it.
4. Choose **Change expiry** to renew access, **Rotate secret** to replace a lost or shared link, or **Revoke** to withdraw access. Rotation produces a fresh link. The inventory shows usernames and expiry times and omits the secrets.

The official Telegram MTProxy client sends a secret at connection time. User Manager supplies the account identity for administrative issuance and renewal. The service keeps track of which personal key belongs to each account. [Telegram proxy documentation](https://core.telegram.org/proxy)

While the dashboard is running, it checks managed keys every minute. A confirmed disabled or deleted account triggers revocation. A failed account lookup leaves the key subject to its existing expiry. Read the last reconciliation time in the dashboard. User Manager profile quotas and RADIUS session accounting are separate from this check. Expiry bounds new proxy connections, and an existing Telegram connection can outlive a key change.

## Manage SOCKS5

Open **Users & VPN → SOCKS5** to inspect the configured container, public endpoint, RADIUS endpoint, lifecycle and resource usage. The service controls start or stop that container and change its startup, logging and memory settings. Stop the container before changing its memory limit. Use **Global RADIUS accounts** to manage users, passwords and profile assignments. The routing view shows active routing marks for the container and opens the routing and destination-list editors.

### Change one user's SOCKS5 access

Select the router, open **User access**, find the User Manager username and switch its SOCKS5 access off or on. Blocking a user rejects new direct and TLS-wrapped SOCKS5 connections and closes that user's open proxy connections. Other users keep their sessions. The account's password, profiles, OpenVPN access and personal MTProxy keys keep their existing settings.

Accounts start with SOCKS5 allowed. Allowing an account that is globally disabled in User Manager still leaves RADIUS authentication disabled for that account. The SOCKS5 setting belongs to the exact username and survives container and dashboard restarts. If an operator deletes and later recreates a blocked username, the replacement account inherits its SOCKS5 restriction until an operator allows it.

For Telegram, add a **SOCKS5** proxy and enter the public host, TCP port, User Manager username and password. A direct SOCKS5 connection transmits those login credentials without transport encryption between Telegram and the proxy. Avoid placing the password in a shareable URL.

## Connect a managed router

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
    "maxCredentialHours": 720
  }
}
```

Configure Telemt's public link host and port for the Telegram listener. Keep its administration endpoint accessible only to the dashboard host. The optional CA file allows the dashboard to verify a privately issued certificate. The dashboard applies device access scopes and read-only mode to management actions.

Set `socks5.accessDirectory` for a container that runs the SOCKS5 access gate. Mount this dedicated router directory read-only inside the container at `/run/socks-access`. The gate requires its `policy-v1` file and reads one restriction per username. The dashboard uses the router's SFTP connection to update these restrictions. Existing deployments can omit this setting until the gate is installed.
