# WhatsApp chat and media proxy

The managed portal is built from the Rust workspace under `deployments/portal`. From the repository root, run `cargo test --locked -p whatsapp-portal --manifest-path deployments/portal/Cargo.toml`. The HTTPS listener accepts fixed certificates or ACME HTTP-01. In ACME mode it can load a CertMagic certificate for the configured hostname from the existing storage mount. It writes the Rust ACME account and renewed key pair to private files in that mount.

This image forwards WhatsApp chat and media and publishes separate traffic counters for the MikroTik MCP dashboard. It packages the forwarding rules and certificate generator from Meta's WhatsApp proxy, pinned to commit `f48d4b1`. Its MIT license is included at `/usr/share/doc/whatsapp-proxy/LICENSE`. [Upstream source](https://github.com/WhatsApp/proxy/tree/f48d4b1271e01f61674d5e20980dd06d2e002857) · [Docker Hub](https://hub.docker.com/r/alimaster/mikrotik-whatsapp-proxy)

| Service               | Public TCP port                  | Container TCP port | Upstream destination  |
| --------------------- | -------------------------------- | ------------------ | --------------------- |
| Chat with TLS         | 443                              | 443                | `g.whatsapp.net:5222` |
| Chat on a custom port | An available port other than 443 | 5222               | `g.whatsapp.net:5222` |
| Media                 | 587 by default                   | 587                | `whatsapp.net:443`    |

Choose one chat mapping and one media mapping. The upstream client guidance associates chat TLS with public port 443. For a different public chat port, map it to the raw TCP listener on 5222. WhatsApp's message encryption operates end to end. Users share the proxy endpoint, and the proxy sees connection addresses. Voice and video calls are outside the scope of this relay. [Upstream FAQ](https://github.com/WhatsApp/proxy/blob/f48d4b1271e01f61674d5e20980dd06d2e002857/FAQ.md)

## Central Proxy Portal

Use the same image to serve the account portal, five service cards, VPN profile downloads, usage reports and browser management at `portal.alitorki.ir`. The dashboard supplies account policy and settings over a dedicated private bridge. [Central portal deployment and gateway settings](../../../../docs/content/docs/guides/proxy-portal.md)

## Run the standalone WhatsApp RADIUS portal and proxy

Version 1.2.0 starts in managed mode. Phones sign in on an HTTPS page using their User Manager credentials and then connect directly from the native WhatsApp app. A successful login authorizes the public source IP seen by the container for one hour by default, capped by the RADIUS `Session-Timeout` attribute. Every device behind that same public IP can use the relay during that time. After switching networks, reopen the portal on the new connection.

Use a DNS-only record with your provider, pointing directly to the ingress IP. Substitute your own hostname for `wa.example.net`. Prepare two private directories outside the source checkout.

| Directory      | Contents                                                                                                                                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `./wa-private` | `radius.secret` with the NAS shared secret (16–253 bytes, optional trailing newline), plus the HTTPS certificate chain `server.crt` and matching PEM private key `server.key`. Use a certificate trusted by users' phones for the portal hostname. |
| `./wa-access`  | The regular file `policy-v1` and one regular `allow-<hash>` file per eligible account. The hash is lowercase SHA-256 of the exact case-sensitive UTF-8 username. The RADIUS & UM dashboard manages eligibility on RouterOS.                        |

Register the container's actual egress IP with your RADIUS server as a NAS. The portal uses PAP, signs requests with Message-Authenticator, and verifies both authenticators on Access-Accept. Supply the numeric IPv4 address and UDP authentication port. Place the private RADIUS exchange on a trusted network.

```sh
umask 077
mkdir -p wa-access wa-private
touch wa-access/policy-v1
docker volume create whatsapp-usage

# Run after supplying the secret and certificate files in wa-private.
docker run -d --name whatsapp-proxy --restart unless-stopped \
  -e WA_ACCESS_MODE=radius -e WA_PORTAL_HOST=wa.example.net \
  -e SSL_DNS=wa.example.net -e RADIUS_SERVER=192.0.2.1:1812 \
  -p 80:80/tcp -p 443:443/tcp -p 587:587/tcp -p 8443:8443/tcp \
  --mount "type=bind,src=${PWD}/wa-access,dst=/run/whatsapp-access,readonly" \
  --mount "type=bind,src=${PWD}/wa-private,dst=/run/whatsapp-private,readonly" \
  --mount type=volume,source=whatsapp-usage,target=/run/whatsapp-usage \
  docker.io/alimaster/mikrotik-whatsapp-proxy:1.2.0
```

To serve the sign-in page at `https://wa.example.net/` when phones use chat port 5222, replace `-p 443:443/tcp` with `-p 443:8443/tcp -p 5222:5222/tcp` and add `-e WA_PORTAL_PORT=443 -e WA_CHAT_PORT=5222`. Keep the existing 8443 mapping for previously shared links and installed portal apps. In the MCP device configuration, set `whatsapp.portalPort` to `443` and `whatsapp.chatPort` to `5222` so the dashboard generates the matching QR codes.

For a standalone test, grant a test account by creating its marker. On RouterOS, manage this setting in the dashboard.

```sh
USER_NAME=alice
USER_DIGEST=$(printf '%s' "${USER_NAME}" | openssl dgst -sha256 -r | cut -d' ' -f1)
generation=$(openssl rand -hex 16) &&
  printf '%s' "$generation" > "wa-access/.grant-$generation" &&
  mv -n "wa-access/.grant-$generation" "wa-access/allow-${USER_DIGEST}"
rm -f "wa-access/.grant-$generation"
```

Open `http://wa.example.net/` or `https://wa.example.net:8443/` on the same connection the phone will use for WhatsApp. After signing in, tap **Open WhatsApp** or enter the displayed address and ports under **Settings → Storage and data → Proxy → Set up proxy**. The success page includes the expiry in UTC. [WhatsApp Help Center](https://faq.whatsapp.com/520504143274092)

The password field supports password managers and has an eye button to show or hide what you entered. The portal sends a `noindex` directive on its HTTP responses and sign-in page.

The portal authorizes the socket IP it sees. For a public socket IP, the relay looks up its approximate city and country on IPU. For a private connection, such as a phone reaching the public hostname from home Wi-Fi, the browser reads its public IP on the route to IPU from `https://ipu.revue.ir/ip`. The browser sends that address to the portal and the **relay** looks up its location. The page labels the two addresses separately. A browser-reported address can only be used for display. Private addresses and credentials stay out of IPU requests. [IPU API](https://ipu.revue.ir/docs)

Allow outbound TCP 443 from the relay to `ipu.revue.ir`. The private-network fallback also requires IPU to allow the exact portal origin to read `GET /ip` across origins. This includes the HTTPS port. If you host the portal on another origin, arrange that permission for your origin. Login and network access work independently of location lookup.

### Remember a browser across network changes

The source build includes an English sign-in portal with remembered browsers and PWA installation. To run it locally, build with `docker build --target portal -t whatsapp-proxy:local deployments/portal` from the repository root and use `whatsapp-proxy:local` as the image in the run command above.

Leave **Keep me signed in** selected on a personal device. After moving from Wi-Fi to mobile data, open the portal again in the same browser and select **Allow this network**. This moves the browser’s grant to its current public IP. Other browsers with their own grants keep their access. **Sign out of this device** ends this browser’s remembered session. Clear the checkbox at login when using a shared device.

The browser holds an opaque `Secure`, `HttpOnly` cookie. The portal persists token digests and their authorization metadata in the private usage volume so a remembered browser can resume after a relay restart. Passwords are used only for the RADIUS exchange. Keep that volume mounted across container replacements.

A remembered session expires at the original RADIUS `Session-Timeout`, capped at seven days. If RADIUS omits the attribute, the portal uses `WA_LEASE_SECONDS` (one hour by default). Changing networks does not extend this deadline. Each IP grant is limited to the configured lease and the time remaining on the session. A change made only at the RADIUS server takes effect on the next password authentication. To end existing portal sessions immediately, disconnect the user or revoke WhatsApp access in the dashboard. Granting access again requires a fresh sign-in.

### Install the sign-in portal

Open the HTTPS portal in your phone or desktop browser and choose **Install portal app**. You can install it before signing in or from the page with **Open WhatsApp**. The button opens the browser’s installation prompt when available. It shows instructions for your browser otherwise. On iPhone or iPad, use **Safari → Share → Add to Home Screen**. On a Mac with Safari 17 or later, use **File → Add to Dock**.

The installed app opens the same portal hostname and port so you can renew access when your network changes. Signing in requires a network connection. If the portal is unreachable, the app offers a retry link. It keeps credentials, sign-in forms and access receipts out of offline storage. WhatsApp continues to handle chat and media in its own app.

### Get an alert when your public IP changes

After sign-in, **Your devices** shows the account’s saved browsers and up to 16 recent temporary browser sessions with a valid network grant. **This device** identifies the browser displaying the page. A temporary sign-in displays the list on the sign-in receipt. Turning on network alerts sends a one-time **Network alerts are on** confirmation. Opening that confirmation brings you back to the portal.

Sign in with **Keep me signed in**, then select **Enable network alerts** and allow notifications. After a network change, tap the notification to move this browser's access to the IP the portal now sees. A background check alone leaves the current grant in place. If the IP changes again before you tap or the account loses access, the portal checks the session again. The original RADIUS expiry still applies. Select **Disable network alerts** to stop notifications on that browser.

The portal checks when you return to it or reconnect. Browsers that support Background Sync can also check after connectivity returns. Some installed browsers offer Periodic Background Sync and decide when it runs. A phone with the app closed may therefore have to reopen the portal to detect the change. The portal also offers **Allow this network** when system notifications are unavailable. [Chrome's guide to periodic background sync](https://developer.chrome.com/docs/capabilities/periodic-background-sync)

### Ports, expiry and certificates

- Publish TCP 80 for automatic browser redirects. Both `http://wa.example.net/` and `http://wa.example.net:8443/` open the HTTPS sign-in page. If external NAT publishes HTTPS on another port, set `WA_PORTAL_PORT` to that public port and use the same portal port in the dashboard configuration. The default is 8443. Requests containing credentials are accepted only over TLS.
- Set `WA_CHAT_PORT` and `WA_MEDIA_PORT` to the public port numbers presented to phones (defaults 443 and 587). For example, to publish a custom chat port of 55222, map `-p 55222:5222/tcp` and set `WA_CHAT_PORT=55222`. Set `WA_PROXY_HOST` if the relay hostname differs from `WA_PORTAL_HOST`.
- Set `WA_LEASE_SECONDS` to 1–86400 seconds (default 3600). A restart clears all grants. The gate checks policy and expiry every second, including idle connections. Revoking a user removes only that person's grant. Active connections close when the last eligible grant for their IP ends. Disabling an account on the RADIUS server blocks subsequent logins. Revoke its WhatsApp marker to end an existing grant before expiry.
- The portal trusts the peer IP on the TCP connection. Preserve client source addresses through destination NAT for **both** the portal and the proxy. Placing either behind a source-NAT or HTTP reverse proxy can grant its address to other clients or prevent a user's two addresses from matching.
- For automatic public certificates, omit `server.crt` and `server.key`, set `WA_ACME=true`, and mount a **dedicated, private writable** directory at `/run/whatsapp-acme`. Forward external TCP 80 to the container's TCP 80 for Let's Encrypt HTTP-01 challenges throughout the installation's lifetime. Set `WA_ACME_EMAIL` for CA contact if desired. Opting in registers an ACME account for the configured hostname and accepts the CA's terms. Keep the cache (including account and certificate keys) across restarts. Login readiness requires a successful TLS handshake for the expected hostname. The public TCP 443 chat endpoint remains separate from HTTPS login on 8443.
- For an intentionally unrestricted shared relay, set `WA_ACCESS_MODE=public`. This opens the WhatsApp forwarding ports to all permitted network callers and disables the login service. Version 1.0.0 only supports this standalone behavior.

## Use on RouterOS

1. Attach the container to a dedicated VETH and select a root directory on storage with adequate space. The image supports Linux ARM64 and AMD64.
2. Create dedicated router directories for policy, NAS secret/portal TLS, and usage. Configure their container mounts exactly as in the table and Docker command above. Mount the ACME cache read-write if you enable automatic certificates. Use the same environment variables as for Docker.
3. Forward the public portal, chat and media TCP ports to the VETH according to the chart above. For ACME include the HTTP-01 port. If a separate modem handles NAT, forward the same public ports there to the router's WAN address. Limit forwarding to the selected service ports and preserve the original source address. Permit the container to resolve DNS and reach RADIUS, the WhatsApp upstreams, and the CA when using ACME.
4. Configure the device's WhatsApp service in the MCP server with the exact container name, public hostname, chat/media ports and router directories. In **RADIUS & UM → Protocol access**, grant the desired accounts eligibility to sign in. Disabling WhatsApp access affects that proxy grant independently of the rest of the account.
5. On a phone using cellular data, visit the portal, sign in, enable the proxy, send a message and download a photo. Opening a chat or the portal alone exercises only one part of the service. [Dashboard guide](https://mikrotik-mcp.usestrict.dev/docs/dashboard/whatsapp-proxy)

## Check traffic and upstream health

```sh
docker exec whatsapp-proxy cat /run/whatsapp-usage/usage-v1.json
```

Approximately every 30 seconds the container atomically replaces the snapshot with the last successful HAProxy reading. It contains byte counts, accepted TCP sessions and current connections, grouped by chat and media. One phone action may open several sessions. `backendUp` reports the latest upstream TCP health check and is `null` until a result is available. The file's timestamp stays at the last successful reading if collection fails.

The proxy resolves both WhatsApp backends at runtime and prefers IPv4 when a hostname publishes both A and AAAA records. This supports IPv4-only RouterOS VETH deployments. At startup, allow DNS resolution and the first upstream check to complete before interpreting the status.

Each proxy restart creates a new counter epoch. The dashboard stores the observed history in its database. RADIUS identifies the web login. WhatsApp TCP connections share the granted source IP, so byte and connection totals continue to describe the service as a whole. HAProxy serves its statistics interface on container loopback only.

## Connection audit

In RADIUS mode, the source build records admitted chat and media TCP streams in `/run/whatsapp-usage/sessions-v1.json`. Each stream gets a random session ID, the peer IP observed on its socket, opening and last-observed times, an end time when closed, and separate counts of successfully relayed upload and download bytes. The account is the sole active grant for that IP when the gate admits the connection. Multiple active grants produce a shared-IP row with an empty account field. The independent public mode has no RADIUS gate and offers aggregate channel counters.

The relay journals starts and completions so the dashboard can pick up short-lived streams between polls. It publishes snapshots every five seconds during activity and retains live streams alongside the most recent 2,048 completed or interrupted streams. The eviction counter records how many older rows have left the relay. After an unexpected restart the last durable samples are marked interrupted, with their last observed times and byte counts. Back up the private usage volume while the relay is stopped to preserve both the snapshot and journal. Earlier images provide channel or account counters according to their version.

## Build and publish

From the repository root, build a local image, then exercise chat, media and the usage snapshot on a test deployment.

```sh
IMAGE=docker.io/alimaster/mikrotik-whatsapp-proxy
VERSION=1.4.0
cargo test --locked --manifest-path deployments/portal/Cargo.toml -p whatsapp-portal
docker buildx build --target portal --load --tag "${IMAGE}:${VERSION}" deployments/portal
```

The DNS regression test supplies A and AAAA records for both upstreams on an isolated IPv4-only Docker network, then verifies both transports and a SHA-256 receipt for a 2 MiB media upload. The fixture replies two seconds after the sender finishes writing. The media proxy allows up to 60 seconds of inactivity while one direction is closed. Run it against each platform of the release candidate with Python 3 and Docker.

```sh
python3 deployments/portal/relays/whatsapp/tests/dualstack.py "${IMAGE}:${VERSION}" linux/amd64
python3 deployments/portal/relays/whatsapp/tests/dualstack.py "${IMAGE}:${VERSION}" linux/arm64
```

Sign in to the publishing account and select a new version for each release. The final image uses one filesystem layer per architecture, and the published index contains the two runnable Linux platforms.

```sh
docker login --username alimaster
docker buildx build --target portal --platform linux/amd64,linux/arm64 \
  --provenance=false --sbom=false --push \
  --tag "${IMAGE}:${VERSION}" deployments/portal
docker buildx imagetools inspect "${IMAGE}:${VERSION}"
DIGEST=$(docker buildx imagetools inspect --format '{{.Manifest.Digest}}' "${IMAGE}:${VERSION}")
```

Run the published `${IMAGE}@${DIGEST}` on both architectures and repeat the connection and snapshot checks. Promote the tested index by digest.

```sh
docker buildx imagetools create --tag "${IMAGE}:latest" "${IMAGE}@${DIGEST}"
test "$(docker buildx imagetools inspect --format '{{.Manifest.Digest}}' "${IMAGE}:latest")" = "${DIGEST}"
```

For managed starts on RouterOS, inspect each platform manifest's `.config.digest` and register those config digests and the release version in `src/whatsapp/images.ts`. RouterOS can report only a bare version tag for local imports. Run `bunx vp test run tests/whatsapp-proxy.spec.ts` and ship the corresponding dashboard build before starting the new version from it.
