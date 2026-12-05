---
title: "WhatsApp Proxy"
description: "Grant portal access in RADIUS, connect WhatsApp directly and compare chat and media activity."
---

Open **Users & VPN → WhatsApp Proxy** and choose the router hosting the relay. The phone connects directly after a one-time sign-in for its current public IP. The dashboard shows chat and media separately.

![Dashboard example showing separate chat and media TCP health, mobile setup and seven days of sample traffic](/screenshots/whatsapp-proxy.jpg)

## Allow an account

1. Choose **RADIUS protocol access** on the proxy page. This opens the access matrix for the same router with the **WhatsApp Proxy** column selected.
2. Turn on the switch in the account’s **WhatsApp Proxy** cell. The change saves immediately. The reset control restores the protocol default. Accounts with no override follow the protocol default. Routers using native access expose their WhatsApp controls below the report.
3. Give the user the sign-in page and connection details under **Connect a phone**. The account password belongs in the HTTPS portal.

The portal validates the account with RADIUS and grants its source IP a temporary lease. People behind the same NAT or carrier gateway can share that lease. Revoking WhatsApp permission withdraws that account's grant. An IP with another valid grant remains eligible. Restarting the relay clears its leases.

## Connected and eligible users

The first tab shows users with measured open sockets and the RADIUS accounts allowed to sign in. Select a connected user and choose **Disconnect** to end that account's current leases and attributable tunnels. The account can sign in again. To withdraw future sign-in rights, follow the RADIUS management link and revoke WhatsApp access. On a shared IP, another account with a valid grant can continue using the relay.

Use **All users** for combined traffic, or choose a username to see its upload, download, connections and peak activity for the selected period. A connection admitted while the public IP has exactly one valid lease is attributed to that lease holder. If several accounts have grants on the IP when the connection opens, the relay counts the socket and its bytes as shared. The dashboard identifies this traffic separately. Connections that predate the account-aware runtime contribute to channel history only. An account with permission and no recent session appears in the eligible list.

## Inspect an individual connection

Open **Audit** to see a row for each admitted chat or media connection on the selected router. **User** shows the account with the sole valid lease when the connection opened. **Shared IP** means several accounts held leases for the same source address at that point. A phone can open several connections, each with its own start time and byte counters.

The table shows the source IPv4 or IPv6 address, approximate city and country from the local GeoIP database, and a country flag when available. Start times are local to your browser. **Download** counts bytes delivered to the client and **Upload** counts bytes received from it. **Connected** rows show the last sampled totals. **Closed** rows show the final duration and counters. For **Interrupted** or **Unknown** rows, the duration is a lower bound through the last observation.

Select a row to inspect exact byte counts, the last observation time and, for a closed connection, its end time.

Individual records begin when the relay supplies session snapshots. If the relay’s recent-connection buffer fills during a collection gap, the audit can miss connections from that period. The dashboard stores the records in `proxy-usage.db` and keeps up to `dashboard.maxEvents` historical rows per router and protocol, alongside active connections. Older channel measurements remain on **Overview**.

## Connect a phone

1. In **Connect a phone → 1. Sign in**, scan the portal QR code or open its HTTPS link in the phone browser. Sign in on the network WhatsApp will use. Leave **Keep me signed in** selected on your own device.
2. Select **Open WhatsApp** on the portal's success page and confirm the proxy in the app. If you are sharing the settings from the dashboard, choose **Show WhatsApp settings** and scan the second QR code. The link carries the shared host and ports. Both dashboard QR codes are generated in the browser.
3. To connect manually, open **Settings → Storage and data → Proxy → Set up proxy** in WhatsApp. Enter the displayed host, chat port, media port and chat TLS setting. Save and enable the proxy.
4. Send a message, then download a photo to check both routes from the handset. The upstream implementation supports chat and media. Voice and video calls are outside its scope. [WhatsApp Help Center](https://faq.whatsapp.com/520504143274092) · [Upstream proxy](https://github.com/WhatsApp/proxy)

After switching between Wi-Fi and mobile data, reopen the portal in the same browser or installed app. Select **Allow this network** for the remembered account to move this browser’s access to the new IP. When the session expires, the portal asks for the RADIUS username and password again. Use **Sign out of this device** to forget the account on this browser. On a shared device, clear **Keep me signed in** before the first sign-in.

After signing in, find your portal sessions under **Your devices**. **This device** identifies the browser you are using. The list shows the browser and operating system when known, whether the sign-in was saved, and when it expires. **Network access active** means the session currently has a valid network grant. Older saved sessions may have no recorded browser name or sign-in time.

The browser’s password manager can fill both fields. The eye inside the password field shows or hides what you entered. If the form repeatedly refreshes, allow cookies for the portal hostname. Both the sign-in page and the confirmation page carry the `noindex` directive.

The portal shows the IP used for access. On home Wi-Fi or another private connection, it can also show the public IP that IPU sees from your browser. The city and country describe that public IP. This distinction matters with split routing, where domestic sites and international sites can see different IPs. The relay retrieves location details from IPU. If a browser privacy relay gives WhatsApp a different address, the grant still applies to the connection IP seen by the portal.

### Install the sign-in portal on your phone

Open the HTTPS sign-in page in your phone’s browser and tap **Install portal app**. When the browser offers installation, confirm it. On iPhone, open the page in Safari, tap **Share**, then **Add to Home Screen**. The new icon opens this proxy’s sign-in portal.

Use the icon to renew access when your network changes. Renewal requires an internet connection. If you open the installed portal offline, it shows a reconnect guide. After renewal, tap **Open WhatsApp** to continue in WhatsApp.

### Receive network-change alerts

The first time you enable alerts on a browser, it sends a **Network alerts are on** notification. Tap it to open the portal. Refreshing the page keeps your preference. If the browser cannot show the confirmation, the portal offers a retry.

After signing in with **Keep me signed in**, select **Enable network alerts** and allow notifications. When the portal detects that your public IP changed, tap the notification to authorize the new network. The browser checks that the notification still matches your network and that your session is valid. You can also use **Allow this network** inside the portal. **Disable network alerts** turns off notifications for that browser.

Background checks depend on the browser and operating system. If an alert hasn't arrived after switching networks, open the portal to check immediately. On iPhone or iPad, add the portal to the Home Screen and open it there to request notification permission. [WebKit's guide to notifications for Home Screen apps](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

## Make the endpoint reachable

Point your public DNS record directly at the ingress address. The HTTPS portal needs a trusted certificate for that hostname. Use a DNS-only record when the DNS provider's HTTP proxy does not support raw TCP for the chat and media ports. Forward the configured portal, chat and media TCP ports through the router and any upstream modem. Retain the source IP through to the container so a sign-in authorizes the correct network.

| Public port                  | Container port                       | Purpose                                              |
| ---------------------------- | ------------------------------------ | ---------------------------------------------------- |
| 80                           | 80                                   | Redirect to HTTPS and handle ACME HTTP-01 challenges |
| 8443 by default              | 8443                                 | HTTPS portal for RADIUS sign-in                      |
| 443, or a chosen custom port | 443 for TLS, 5222 for custom raw TCP | WhatsApp chat                                        |
| 587 by default               | 587                                  | Media                                                |

With image 1.2.0 or later, entering the portal hostname over HTTP opens the HTTPS sign-in page. Plain HTTP on the explicit portal port also redirects. Set `WA_PORTAL_PORT` on the container if the external HTTPS port differs from 8443.

To share a sign-in URL without a port number when chat already uses TCP 5222, forward public TCP 443 to the portal’s TCP 8443 listener. Set `WA_PORTAL_PORT=443` for HTTP redirects and `whatsapp.portalPort` to `443` in the device configuration for the dashboard link and QR code. You can keep the public 8443 mapping for existing bookmarks and installed apps. Installing from the new URL and enabling notifications there registers the app on the new origin.

The native client associates chat TLS with port 443. Inspect the listener mappings when chat connects and media does not, or when the public chat port differs from 443. [Upstream port guidance](https://github.com/WhatsApp/proxy/blob/f48d4b1271e01f61674d5e20980dd06d2e002857/FAQ.md)

## Read the history

| Metric              | What it measures                                                                                                                            |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Upload and download | Bytes entering and leaving the selected proxy listener. Media includes its TLS transport.                                                   |
| Connections         | Accepted TCP sessions. One phone can open several sessions.                                                                                 |
| Active connections  | Sessions open when the most recent snapshot was taken.                                                                                      |
| Peak concurrent     | Highest sampled concurrency in the selected window.                                                                                         |
| Upstream health     | The relay's last TCP check to the corresponding WhatsApp backend. Phone connectivity also depends on DNS, the IP lease and port forwarding. |

Select **Both channels**, **Chat** or **Media** and choose a reporting period. The first snapshot establishes a baseline. Later samples supply deltas for the dashboard's usage history. A restart begins a new counter epoch. If fresh snapshots stop, check the selected container and its writable usage mount. The portal identifies the account that requested each IP lease. The relay measures channel totals independently from the per-account gate counters.

## Install the image

New installations use the official [Portal Atlas image](https://hub.docker.com/r/alimaster/mikrotik-portal-atlas) with a version tag such as `alimaster/mikrotik-portal-atlas:1.5.0`. The [Portal Atlas setup guide](/docs/guides/proxy-portal) covers the RADIUS NAS registration, private mounts, certificates and ingress. Choose the WhatsApp service in the portal access policy and register the managed relay in the dashboard. In **Relay details**, authorized operators can start or stop the configured container. Stopping it disconnects both channels. [RouterOS containers](/docs/guides/routeros-containers)
